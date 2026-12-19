package updater

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	agytheme "github.com/Spanless/AgyTheme"
	"github.com/Spanless/AgyTheme/internal/installer"
	"github.com/Spanless/AgyTheme/internal/shared"
)

type persistedState struct {
	Version        string            `json:"version,omitempty"`
	PrevVersion    string            `json:"prevVersion,omitempty"`
	Features       map[string]bool   `json:"features,omitempty"`
	ArgvManaged    map[string]string `json:"argvManaged"`
	RolledBackFrom string            `json:"rolledBackFrom,omitempty"`
}

// UpdateLockFile returns the OS advisory lock path shared across Sidecar, MCP Server, and CLI update/install/rollback operations.
func UpdateLockFile() string {
	return filepath.Join(shared.RuntimeDir(), "agytheme-update.lock")
}

// AcquireUpdateLock acquires the cross-process OS advisory lock for binary swap operations.
func AcquireUpdateLock() (*shared.InstanceLock, error) {
	lock, holder, ok, err := shared.TryAcquireInstanceLock(UpdateLockFile())
	if err != nil {
		return nil, fmt.Errorf("无法获取更新锁: %w", err)
	}
	if !ok {
		if holder > 0 {
			return nil, fmt.Errorf("另一个 AgyTheme 进程 (PID %d) 正在执行更新或回滚，请稍候", holder)
		}
		return nil, errors.New("另一个 AgyTheme 进程正在执行更新或回滚，请稍候")
	}
	return lock, nil
}

const (
	DefaultAPIBaseURL = "https://api.github.com/repos/Spanless/AgyTheme"
	releasesCacheTTL  = 10 * time.Minute
	maxReleasesBytes  = 4 << 20
	maxZipBytes       = 128 << 20
	maxSumsBytes      = 1 << 20
	maxEntryBytes     = 64 << 20
)

var semverRe = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$`)

var defaultAllowedHosts = []string{
	"api.github.com",
	"github.com",
	"objects.githubusercontent.com",
	"release-assets.githubusercontent.com",
	"github-releases.githubusercontent.com",
}

type CheckResult struct {
	CurrentVersion  string `json:"currentVersion"`
	LatestVersion   string `json:"latestVersion,omitempty"`
	UpdateAvailable bool   `json:"updateAvailable"`
	Status          string `json:"status"` // up_to_date | update_available | no_release | error
	ReleaseNote     string `json:"releaseNote,omitempty"`
	ReleaseBody     string `json:"releaseBody,omitempty"`
	PublishedAt     string `json:"publishedAt,omitempty"`
	ReleaseURL      string `json:"releaseUrl,omitempty"`
	AssetName       string `json:"assetName,omitempty"`
	AssetURL        string `json:"-"`
	SumsURL         string `json:"-"`
	CheckedAt       int64  `json:"checkedAt"`
	Error           string `json:"error,omitempty"`
}

type Status struct {
	Phase           string `json:"phase"` // idle | checking | downloading | verifying | installing | restarting | done | error
	Percent         int    `json:"percent"`
	Message         string `json:"message,omitempty"`
	Error           string `json:"error,omitempty"`
	CurrentVersion  string `json:"currentVersion"`
	LatestVersion   string `json:"latestVersion,omitempty"`
	UpdateAvailable bool   `json:"updateAvailable"`
	CheckStatus     string `json:"checkStatus,omitempty"`
	ReleaseNote     string `json:"releaseNote,omitempty"`
	ReleaseBody     string `json:"releaseBody,omitempty"`
	PublishedAt     string `json:"publishedAt,omitempty"`
	ReleaseURL      string `json:"releaseUrl,omitempty"`
	CheckedAt       int64  `json:"checkedAt,omitempty"`
}

type ReleaseEntry struct {
	Version     string `json:"version"`               // normalized SemVer without 'v', e.g. "0.4.1"
	Tag         string `json:"tag"`                   // e.g. "v0.4.1"
	PublishedAt string `json:"publishedAt,omitempty"` // YYYY-MM-DD or RFC3339
	Body        string `json:"body"`
	ReleaseURL  string `json:"releaseUrl,omitempty"`
	Prerelease  bool   `json:"prerelease,omitempty"`
	IsCurrent   bool   `json:"isCurrent,omitempty"`
	IsNewer     bool   `json:"isNewer,omitempty"`
}

type ReleasesResult struct {
	CurrentVersion  string         `json:"currentVersion"`
	LatestVersion   string         `json:"latestVersion,omitempty"`
	UpdateAvailable bool           `json:"updateAvailable"`
	Releases        []ReleaseEntry `json:"releases"`
	Stale           bool           `json:"stale,omitempty"`
	CachedAt        int64          `json:"cachedAt,omitempty"`
	Error           string         `json:"error,omitempty"`
}

type RollbackResult struct {
	Version        string `json:"version"`
	PrevVersion    string `json:"prevVersion,omitempty"`
	RestoredTo     string `json:"restoredTo"`
	MetadataSynced bool   `json:"metadataSynced"`
}

type Config struct {
	CurrentVersion string
	PluginDir      string
	RootDir        string
	GOOS           string
	GOARCH         string
	APIBaseURL     string
	HTTPClient     *http.Client
	PostSwap       func(newBin, rootDir string)
}

type Updater struct {
	cfg            Config
	envOverride    bool
	mu             sync.Mutex
	releasesMu     sync.Mutex
	last           *CheckResult
	status         Status
	applying       bool
	rolledBackFrom string
}

func New(cfg Config) *Updater {
	if cfg.CurrentVersion == "" {
		cfg.CurrentVersion = agytheme.Version
	}
	if cfg.PluginDir == "" {
		cfg.PluginDir = installer.PluginDir(installer.DefaultPluginsDir())
	}
	if cfg.RootDir == "" {
		cfg.RootDir = installer.DefaultTargetDir()
	}
	if cfg.GOOS == "" {
		cfg.GOOS = runtime.GOOS
	}
	if cfg.GOARCH == "" {
		cfg.GOARCH = runtime.GOARCH
	}
	envOverride := false
	if strings.TrimSpace(cfg.APIBaseURL) == "" {
		if envURL := strings.TrimSpace(os.Getenv("AGYTHEME_API_BASE_URL")); envURL != "" {
			cfg.APIBaseURL = envURL
			envOverride = true
		} else {
			cfg.APIBaseURL = DefaultAPIBaseURL
		}
	}
	cfg.APIBaseURL = strings.TrimSpace(cfg.APIBaseURL)
	u := &Updater{
		cfg:         cfg,
		envOverride: envOverride,
		status: Status{
			Phase:          "idle",
			CurrentVersion: normalizeVer(cfg.CurrentVersion),
		},
	}
	return u
}

func (u *Updater) Status() Status {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.status
}

func (u *Updater) currentVersion() string {
	u.mu.Lock()
	v := u.cfg.CurrentVersion
	u.mu.Unlock()
	return normalizeVer(v)
}

func (u *Updater) rolledBackVersion() string {
	var st persistedState
	if shared.ReadJSONFile(filepath.Join(u.cfg.RootDir, "state.json"), &st) {
		return normalizeVer(st.RolledBackFrom)
	}
	u.mu.Lock()
	v := u.rolledBackFrom
	u.mu.Unlock()
	return normalizeVer(v)
}

func (u *Updater) PrevVersion() string {
	prev := installer.PluginPrevBinary(u.cfg.PluginDir)
	if !shared.FileExists(prev) {
		return ""
	}
	var st persistedState
	if shared.ReadJSONFile(filepath.Join(u.cfg.RootDir, "state.json"), &st) && st.PrevVersion != "" {
		return normalizeVer(st.PrevVersion)
	}
	return ""
}

func (u *Updater) RollbackAvailable() bool {
	return shared.FileExists(installer.PluginPrevBinary(u.cfg.PluginDir))
}

func (u *Updater) client() *http.Client {
	base := u.cfg.HTTPClient
	if base == nil {
		base = &http.Client{Timeout: 90 * time.Second}
	}
	clone := *base
	clone.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return errors.New("too many redirects")
		}
		for _, prev := range via {
			if strings.EqualFold(prev.URL.Scheme, "https") && !strings.EqualFold(req.URL.Scheme, "https") {
				return errors.New("https to http redirect rejected")
			}
		}
		return u.validateURL(req.URL.String())
	}
	return &clone
}

func (u *Updater) validateURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("invalid url: %w", err)
	}
	if parsed.User != nil {
		return errors.New("url credentials rejected")
	}
	scheme := strings.ToLower(parsed.Scheme)
	host := strings.ToLower(parsed.Hostname())
	if host == "" {
		return errors.New("missing url host")
	}
	customBase, baseErr := url.Parse(u.cfg.APIBaseURL)
	if baseErr == nil && customBase != nil && customBase.User == nil && customBase.Host != "" && strings.EqualFold(parsed.Host, customBase.Host) {
		if !u.envOverride || shared.IsLoopbackHost(host) {
			if scheme == "https" || (strings.EqualFold(customBase.Scheme, "http") && scheme == "http") {
				return nil
			}
			return fmt.Errorf("unsupported scheme %q", parsed.Scheme)
		}
	}
	if scheme != "https" {
		return fmt.Errorf("non-https download url rejected: %s", parsed.Scheme)
	}
	if port := parsed.Port(); port != "" && port != "443" {
		return fmt.Errorf("untrusted port %q", port)
	}
	for _, allowed := range defaultAllowedHosts {
		if host == allowed {
			return nil
		}
	}
	return fmt.Errorf("untrusted host %q", host)
}

type ghRelease struct {
	TagName     string    `json:"tag_name"`
	Body        string    `json:"body"`
	HTMLURL     string    `json:"html_url"`
	PublishedAt string    `json:"published_at"`
	Draft       bool      `json:"draft"`
	Prerelease  bool      `json:"prerelease"`
	Assets      []ghAsset `json:"assets"`
}

type ghAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

func (u *Updater) Check(ctx context.Context) CheckResult {
	cur := u.currentVersion()
	now := time.Now().Unix()

	u.mu.Lock()
	if !u.applying {
		u.status.Phase = "checking"
		u.status.Error = ""
		u.status.Message = "正在检查更新…"
	}
	u.mu.Unlock()

	endpoint := strings.TrimRight(u.cfg.APIBaseURL, "/") + "/releases/latest"
	if err := u.validateURL(endpoint); err != nil {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "error", CheckedAt: now, Error: err.Error()})
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "error", CheckedAt: now, Error: err.Error()})
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "AgyTheme/"+cur)

	resp, err := u.client().Do(req)
	if err != nil {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "error", CheckedAt: now, Error: "网络请求失败"})
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "no_release", CheckedAt: now})
	}
	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "error", CheckedAt: now, Error: "请求受限，请稍后重试"})
	}
	if resp.StatusCode != http.StatusOK {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "error", CheckedAt: now, Error: fmt.Sprintf("检查失败 (HTTP %d)", resp.StatusCode)})
	}

	var rel ghRelease
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxSumsBytes)).Decode(&rel); err != nil {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "error", CheckedAt: now, Error: "解析版本信息失败"})
	}

	latest := normalizeVer(rel.TagName)
	if latest == "" {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "no_release", CheckedAt: now})
	}
	if !isStrictSemVer(latest) {
		return u.finishCheck(CheckResult{CurrentVersion: cur, Status: "error", CheckedAt: now, Error: "版本标签格式无效"})
	}

	avail := shared.CompareVersion(latest, cur) > 0
	assetName, assetURL, sumsURL := pickReleaseAssets(rel.Assets, latest, u.cfg.GOOS)
	status := "up_to_date"
	if avail {
		status = "update_available"
	}
	embBody, embPubAt := lookupEmbeddedRelease(agytheme.EmbeddedChangelog, latest)
	releaseBody := resolveReleaseBody(rel.Body, embBody)
	pubAt := strings.TrimSpace(rel.PublishedAt)
	if pubAt == "" {
		pubAt = embPubAt
	}
	return u.finishCheck(CheckResult{
		CurrentVersion:  cur,
		LatestVersion:   latest,
		UpdateAvailable: avail,
		Status:          status,
		ReleaseNote:     summarizeReleaseBody(releaseBody),
		ReleaseBody:     releaseBody,
		PublishedAt:     pubAt,
		ReleaseURL:      u.sanitizeReleaseURL(rel.HTMLURL),
		AssetName:       assetName,
		AssetURL:        assetURL,
		SumsURL:         sumsURL,
		CheckedAt:       now,
	})
}

// BackgroundCheck skips outbound GitHub requests when autoUpdate is disabled.
func (u *Updater) BackgroundCheck(ctx context.Context, autoUpdate bool) (CheckResult, bool) {
	if !autoUpdate {
		return CheckResult{}, false
	}
	return u.CheckAndAutoApply(ctx, true), true
}

func (u *Updater) CheckAndAutoApply(ctx context.Context, autoApply bool) CheckResult {
	res := u.Check(ctx)
	if !autoApply || !res.UpdateAvailable || res.AssetURL == "" {
		return res
	}
	if rb := u.rolledBackVersion(); rb != "" && rb == normalizeVer(res.LatestVersion) {
		return res
	}
	u.StartApply()
	return res
}

func (u *Updater) MaybeAutoApplyCached() bool {
	u.mu.Lock()
	cached := u.last
	applying := u.applying
	u.mu.Unlock()
	if applying || cached == nil || !cached.UpdateAvailable || cached.AssetURL == "" {
		return false
	}
	if rb := u.rolledBackVersion(); rb != "" && rb == normalizeVer(cached.LatestVersion) {
		return false
	}
	u.StartApply()
	return true
}

func (u *Updater) finishCheck(res CheckResult) CheckResult {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.last = &res
	if !u.applying {
		u.status.Phase = "idle"
		u.status.Percent = 0
		u.status.Message = ""
		u.status.Error = res.Error
		u.status.CurrentVersion = res.CurrentVersion
		u.status.LatestVersion = res.LatestVersion
		u.status.UpdateAvailable = res.UpdateAvailable
		u.status.CheckStatus = res.Status
		u.status.ReleaseNote = res.ReleaseNote
		u.status.ReleaseBody = res.ReleaseBody
		u.status.PublishedAt = res.PublishedAt
		u.status.ReleaseURL = res.ReleaseURL
		u.status.CheckedAt = res.CheckedAt
	}
	return res
}

func (u *Updater) StartApply() Status {
	u.mu.Lock()
	if u.applying {
		st := u.status
		u.mu.Unlock()
		return st
	}
	u.applying = true
	u.status.Phase = "downloading"
	u.status.Percent = 5
	u.status.Message = "准备更新…"
	u.status.Error = ""
	st := u.status
	u.mu.Unlock()

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		_ = u.runApply(ctx)
	}()
	return st
}

func (u *Updater) Apply(ctx context.Context) error {
	u.mu.Lock()
	if u.applying {
		u.mu.Unlock()
		return errors.New("update already in progress")
	}
	u.applying = true
	u.status.Phase = "downloading"
	u.status.Percent = 5
	u.status.Message = "准备更新…"
	u.status.Error = ""
	u.mu.Unlock()
	return u.runApply(ctx)
}

func (u *Updater) setProgress(phase string, pct int, msg string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.status.Phase = phase
	u.status.Percent = pct
	u.status.Message = msg
}

func (u *Updater) failApply(err error) error {
	u.mu.Lock()
	u.applying = false
	u.status.Phase = "error"
	u.status.Error = err.Error()
	u.status.Message = err.Error()
	u.mu.Unlock()
	return err
}

func (u *Updater) runApply(ctx context.Context) error {
	updateLock, err := AcquireUpdateLock()
	if err != nil {
		return u.failApply(err)
	}
	releasedLock := false
	releaseLock := func() {
		if !releasedLock {
			releasedLock = true
			updateLock.Release()
		}
	}
	defer releaseLock()

	u.mu.Lock()
	cached := u.last
	u.mu.Unlock()

	var rel CheckResult
	if cached != nil && cached.UpdateAvailable && cached.AssetURL != "" {
		rel = *cached
	} else {
		rel = u.Check(ctx)
		if rel.Status == "error" {
			return u.failApply(errors.New(rel.Error))
		}
		if !rel.UpdateAvailable {
			u.mu.Lock()
			u.applying = false
			u.status.Phase = "idle"
			u.status.Percent = 0
			u.status.Message = "已是最新版本"
			u.mu.Unlock()
			return nil
		}
	}

	if rel.AssetURL == "" || rel.AssetName == "" {
		return u.failApply(errors.New("未找到当前平台安装包"))
	}
	if filepath.Base(rel.AssetName) != rel.AssetName || strings.ContainsAny(rel.AssetName, `/\`) {
		return u.failApply(errors.New("安装包文件名无效"))
	}
	if rel.SumsURL == "" {
		return u.failApply(errors.New("发布包缺少校验文件"))
	}
	if err := u.validateURL(rel.AssetURL); err != nil {
		return u.failApply(err)
	}
	if err := u.validateURL(rel.SumsURL); err != nil {
		return u.failApply(err)
	}

	tmpDir, err := os.MkdirTemp("", "agytheme-update-*")
	if err != nil {
		return u.failApply(fmt.Errorf("创建临时目录失败: %w", err))
	}
	defer func() { _ = shared.MoveToTrash(tmpDir) }()

	u.setProgress("downloading", 10, "正在下载更新包…")
	zipPath := filepath.Join(tmpDir, rel.AssetName)
	if err := u.downloadFile(ctx, rel.AssetURL, zipPath, maxZipBytes, func(done, total int64) {
		if total > 0 {
			pct := 10 + int((done*55)/total)
			if pct > 65 {
				pct = 65
			}
			u.setProgress("downloading", pct, "正在下载更新包…")
		}
	}); err != nil {
		return u.failApply(fmt.Errorf("下载失败: %w", err))
	}

	u.setProgress("verifying", 68, "正在校验安装包…")
	sumsBytes, err := u.downloadBytes(ctx, rel.SumsURL, maxSumsBytes)
	if err != nil {
		return u.failApply(fmt.Errorf("获取校验信息失败: %w", err))
	}
	expectedHash, ok := ParseSHA256Sums(string(sumsBytes), rel.AssetName)
	if !ok {
		return u.failApply(errors.New("校验清单中缺少当前安装包条目"))
	}
	actualHash, err := fileSHA256(zipPath)
	if err != nil {
		return u.failApply(fmt.Errorf("校验计算失败: %w", err))
	}
	if subtle.ConstantTimeCompare([]byte(strings.ToLower(actualHash)), []byte(strings.ToLower(expectedHash))) != 1 {
		return u.failApply(errors.New("安装包完整性校验失败"))
	}

	u.setProgress("installing", 78, "正在替换程序…")
	bin := u.pluginBinary()
	if err := u.installFromZipWithRollback(zipPath, rel.LatestVersion); err != nil {
		return u.failApply(err)
	}
	releaseLock()

	u.mu.Lock()
	u.applying = false
	u.rolledBackFrom = ""
	u.last = nil
	u.cfg.CurrentVersion = rel.LatestVersion
	u.status.Phase = "done"
	u.status.Percent = 100
	u.status.Message = "已更新到 v" + rel.LatestVersion
	u.status.CurrentVersion = rel.LatestVersion
	u.status.LatestVersion = rel.LatestVersion
	u.status.UpdateAvailable = false
	u.status.CheckStatus = "up_to_date"
	u.status.Error = ""
	u.mu.Unlock()

	u.triggerPostSwap(bin)
	return nil
}

func (u *Updater) Rollback() (RollbackResult, error) {
	u.mu.Lock()
	if u.applying {
		u.mu.Unlock()
		return RollbackResult{}, errors.New("正在更新中，请稍候")
	}
	u.applying = true
	u.mu.Unlock()
	defer func() {
		u.mu.Lock()
		u.applying = false
		u.mu.Unlock()
	}()

	updateLock, err := AcquireUpdateLock()
	if err != nil {
		return RollbackResult{}, err
	}
	releasedLock := false
	releaseLock := func() {
		if !releasedLock {
			releasedLock = true
			updateLock.Release()
		}
	}
	defer releaseLock()

	bin := u.pluginBinary()
	prev := u.pluginPrevBinary()
	if !shared.FileExists(prev) {
		return RollbackResult{}, errors.New("没有可回滚的备份版本")
	}

	stateSnap, err := captureFileSnapshot(filepath.Join(u.cfg.RootDir, "state.json"))
	if err != nil {
		return RollbackResult{}, fmt.Errorf("快照状态文件失败: %w", err)
	}
	sidecarSnap, err := captureFileSnapshot(installer.SidecarFile(u.cfg.PluginDir))
	if err != nil {
		return RollbackResult{}, fmt.Errorf("快照 sidecar 配置失败: %w", err)
	}
	mcpSnap, err := captureFileSnapshot(installer.MCPConfigFile(u.cfg.PluginDir))
	if err != nil {
		return RollbackResult{}, fmt.Errorf("快照 MCP 配置失败: %w", err)
	}
	metaSnaps, preRefs, err := capturePluginMetadataSnapshots(u.cfg.PluginDir, nil)
	if err != nil {
		return RollbackResult{}, fmt.Errorf("快照插件元数据失败: %w", err)
	}

	hadBin := shared.FileExists(bin)
	tmp := fmt.Sprintf("%s.%d.%d.rollback", bin, os.Getpid(), time.Now().UnixNano())
	_ = shared.MoveToTrash(tmp)
	if hadBin {
		if err := os.Rename(bin, tmp); err != nil {
			return RollbackResult{}, fmt.Errorf("无法移动当前程序: %w", err)
		}
	}
	if err := os.Rename(prev, bin); err != nil {
		if hadBin {
			_ = os.Rename(tmp, bin)
		}
		return RollbackResult{}, fmt.Errorf("无法恢复备份程序: %w", err)
	}
	if hadBin {
		if err := os.Rename(tmp, prev); err != nil {
			_ = os.Rename(bin, prev)
			_ = os.Rename(tmp, bin)
			return RollbackResult{}, fmt.Errorf("无法保留当前程序备份: %w", err)
		}
	}

	undoRollback := func() {
		undoTmp := fmt.Sprintf("%s.%d.%d.rollback", bin, os.Getpid(), time.Now().UnixNano())
		movedRestored := false
		if err := os.Rename(bin, undoTmp); err != nil {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to move restored binary during rollback undo: %v\n", err)
		} else {
			movedRestored = true
		}
		if hadBin && shared.FileExists(prev) {
			if err := os.Rename(prev, bin); err != nil {
				fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore prior binary during rollback undo: %v\n", err)
			}
		}
		if movedRestored {
			if err := os.Rename(undoTmp, prev); err != nil {
				fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore backup binary during rollback undo: %v\n", err)
			}
		}
		for _, snap := range metaSnaps {
			if err := snap.restore(); err != nil {
				fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore %s during rollback undo: %v\n", snap.path, err)
			}
		}
		removeAddedSkillRefs(u.cfg.PluginDir, preRefs)
		if err := stateSnap.restore(); err != nil {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore state.json during rollback undo: %v\n", err)
		}
		if err := sidecarSnap.restore(); err != nil {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore sidecar.json during rollback undo: %v\n", err)
		}
		if err := mcpSnap.restore(); err != nil {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore mcp_config.json during rollback undo: %v\n", err)
		}
	}

	curVer, prevVer := u.swapStateVersions(bin)
	metaErr := SyncPluginMetadata(bin, u.cfg.PluginDir)
	if metaErr != nil {
		fmt.Fprintf(os.Stderr, "[updater] warning: failed to sync plugin metadata after rollback: %v\n", metaErr)
	}
	if _, err := installer.WriteSidecar(u.cfg.PluginDir, bin, u.cfg.RootDir); err != nil {
		undoRollback()
		return RollbackResult{}, fmt.Errorf("重写 sidecar 配置失败: %w", err)
	}
	if _, err := installer.WriteMCPConfig(u.cfg.PluginDir, bin, u.cfg.RootDir); err != nil {
		undoRollback()
		return RollbackResult{}, fmt.Errorf("重写 MCP 配置失败: %w", err)
	}
	installer.CleanupPluginBin(filepath.Dir(bin))
	releaseLock()

	u.mu.Lock()
	if prevVer != "" {
		u.rolledBackFrom = normalizeVer(prevVer)
	} else if u.cfg.CurrentVersion != "" {
		u.rolledBackFrom = normalizeVer(u.cfg.CurrentVersion)
	}
	if curVer != "" {
		u.cfg.CurrentVersion = curVer
		u.status.CurrentVersion = curVer
	}
	u.mu.Unlock()

	u.triggerPostSwap(bin)

	return RollbackResult{Version: curVer, PrevVersion: prevVer, RestoredTo: bin, MetadataSynced: metaErr == nil}, nil
}

// SyncPluginMetadata runs the restored binary's stage-plugin command to align plugin.json,
// README.md, and skills with the rolled-back binary. Older binaries only accept a positional path.
func SyncPluginMetadata(bin, pluginDir string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd1 := exec.CommandContext(ctx, bin, "stage-plugin", "--out", pluginDir)
	shared.HideWindow(cmd1)
	if err := cmd1.Run(); err == nil {
		return nil
	}
	cmd2 := exec.CommandContext(ctx, bin, "stage-plugin", pluginDir)
	shared.HideWindow(cmd2)
	return cmd2.Run()
}

func (u *Updater) pluginBinary() string {
	return filepath.Join(u.cfg.PluginDir, "bin", installer.BinaryNameForOS(u.cfg.GOOS))
}

func (u *Updater) pluginPrevBinary() string {
	return u.pluginBinary() + ".prev"
}

func (u *Updater) triggerPostSwap(bin string) {
	if u.cfg.PostSwap != nil {
		u.cfg.PostSwap(bin, u.cfg.RootDir)
		return
	}
	cmd := exec.Command(bin, "daemon", "--once", "--root", u.cfg.RootDir)
	shared.HideWindow(cmd)
	if err := cmd.Start(); err == nil {
		go func() { _ = cmd.Wait() }()
	}
}

type fileSnapshot struct {
	path   string
	exists bool
	skip   bool
	data   []byte
	perm   os.FileMode
}

func captureFileSnapshot(path string) (fileSnapshot, error) {
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) || errors.Is(err, syscall.ENOTDIR) {
			return fileSnapshot{path: path, exists: false}, nil
		}
		return fileSnapshot{}, err
	}
	if info.IsDir() {
		return fileSnapshot{path: path, skip: true}, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return fileSnapshot{}, err
	}
	perm := info.Mode().Perm()
	if perm == 0 {
		perm = 0o644
	}
	return fileSnapshot{path: path, exists: true, data: data, perm: perm}, nil
}

func (s fileSnapshot) restore() error {
	if s.skip {
		return nil
	}
	if !s.exists {
		if err := shared.MoveToTrash(s.path); err != nil && shared.FileExists(s.path) {
			return err
		}
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	return installer.WriteFileAtomic(s.path, s.data, s.perm)
}

func capturePluginMetadataSnapshots(pluginDir string, extraRelPaths []string) ([]fileSnapshot, map[string]bool, error) {
	relSet := map[string]bool{
		"plugin.json":                               true,
		"README.md":                                 true,
		"assets/logo.svg":                           true,
		"skills/" + installer.PluginName + "/SKILL.md": true,
	}
	for _, rel := range extraRelPaths {
		relSet[rel] = true
	}
	preRefs := map[string]bool{}
	refsDir := filepath.Join(pluginDir, "skills", installer.PluginName, "references")
	if entries, err := os.ReadDir(refsDir); err == nil {
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
				continue
			}
			preRefs[e.Name()] = true
			relSet["skills/"+installer.PluginName+"/references/"+e.Name()] = true
		}
	}
	rels := make([]string, 0, len(relSet))
	for rel := range relSet {
		rels = append(rels, rel)
	}
	sort.Strings(rels)
	snaps := make([]fileSnapshot, 0, len(rels))
	for _, rel := range rels {
		snap, err := captureFileSnapshot(filepath.Join(pluginDir, filepath.FromSlash(rel)))
		if err != nil {
			return nil, nil, err
		}
		snaps = append(snaps, snap)
	}
	return snaps, preRefs, nil
}

func removeAddedSkillRefs(pluginDir string, preRefs map[string]bool) {
	refsDir := filepath.Join(pluginDir, "skills", installer.PluginName, "references")
	entries, err := os.ReadDir(refsDir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") || preRefs[e.Name()] {
			continue
		}
		p := filepath.Join(refsDir, e.Name())
		if err := shared.MoveToTrash(p); err != nil && shared.FileExists(p) {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to remove added reference %s during rollback: %v\n", e.Name(), err)
		}
	}
}

func (u *Updater) readReleaseZip(zipPath string) ([]byte, map[string][]byte, error) {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return nil, nil, fmt.Errorf("打开更新包失败: %w", err)
	}
	defer zr.Close()

	wantBinName := fmt.Sprintf("agytheme-%s-%s", u.cfg.GOOS, u.cfg.GOARCH)
	if u.cfg.GOOS == "windows" {
		wantBinName += ".exe"
	}
	wantBinEntry := "agytheme/bin/" + wantBinName

	var binData []byte
	metaFiles := map[string][]byte{}
	metaPreferred := map[string]bool{}

	for _, f := range zr.File {
		name := filepath.ToSlash(strings.TrimPrefix(f.Name, "./"))
		if name == wantBinEntry {
			data, err := readZipEntry(f, maxEntryBytes)
			if err != nil {
				return nil, nil, fmt.Errorf("读取新版本程序失败: %w", err)
			}
			binData = data
		} else if dest, preferred, ok := resolveZipMetaDest(name, f.FileInfo().IsDir()); ok {
			if _, exists := metaFiles[dest]; !exists || (preferred && !metaPreferred[dest]) {
				data, err := readZipEntry(f, maxSumsBytes)
				if err != nil {
					return nil, nil, fmt.Errorf("读取插件元数据 %s 失败: %w", dest, err)
				}
				metaFiles[dest] = data
				metaPreferred[dest] = preferred
			}
		}
	}
	if len(binData) == 0 {
		return nil, nil, fmt.Errorf("更新包内未找到适配当前平台的程序 (%s)", wantBinName)
	}
	return binData, metaFiles, nil
}

func (u *Updater) installFromZipWithRollback(zipPath, newVersion string) error {
	binData, metaFiles, err := u.readReleaseZip(zipPath)
	if err != nil {
		return err
	}

	bin := u.pluginBinary()
	prev := u.pluginPrevBinary()
	if err := os.MkdirAll(filepath.Dir(bin), 0o755); err != nil {
		return fmt.Errorf("创建插件目录失败: %w", err)
	}

	metaKeys := make([]string, 0, len(metaFiles))
	for rel := range metaFiles {
		metaKeys = append(metaKeys, rel)
	}
	sort.Strings(metaKeys)

	stateSnap, err := captureFileSnapshot(filepath.Join(u.cfg.RootDir, "state.json"))
	if err != nil {
		return fmt.Errorf("快照状态文件失败: %w", err)
	}
	sidecarSnap, err := captureFileSnapshot(installer.SidecarFile(u.cfg.PluginDir))
	if err != nil {
		return fmt.Errorf("快照 sidecar 配置失败: %w", err)
	}
	mcpSnap, err := captureFileSnapshot(installer.MCPConfigFile(u.cfg.PluginDir))
	if err != nil {
		return fmt.Errorf("快照 MCP 配置失败: %w", err)
	}
	metaSnaps, _, err := capturePluginMetadataSnapshots(u.cfg.PluginDir, metaKeys)
	if err != nil {
		return fmt.Errorf("快照插件元数据失败: %w", err)
	}

	stagedFile, err := os.CreateTemp(filepath.Dir(bin), "."+filepath.Base(bin)+".*.new")
	if err != nil {
		return fmt.Errorf("创建临时程序文件失败: %w", err)
	}
	staged := stagedFile.Name()
	if _, err := stagedFile.Write(binData); err != nil {
		_ = stagedFile.Close()
		_ = shared.MoveToTrash(staged)
		return fmt.Errorf("写入新程序失败: %w", err)
	}
	if err := stagedFile.Close(); err != nil {
		_ = shared.MoveToTrash(staged)
		return fmt.Errorf("写入新程序失败: %w", err)
	}
	_ = os.Chmod(staged, 0o755)

	hadOldBin := shared.FileExists(bin)
	hadOldPrev := shared.FileExists(prev)
	savedPrev := fmt.Sprintf("%s.%d.%d.old", prev, os.Getpid(), time.Now().UnixNano())
	savedPrevMoved := false
	binMovedToPrev := false

	if hadOldBin {
		if hadOldPrev {
			if err := os.Rename(prev, savedPrev); err != nil {
				_ = shared.MoveToTrash(staged)
				return fmt.Errorf("暂存旧备份程序失败: %w", err)
			}
			savedPrevMoved = true
		}
		if err := os.Rename(bin, prev); err != nil {
			_ = shared.MoveToTrash(staged)
			if savedPrevMoved {
				_ = os.Rename(savedPrev, prev)
			}
			return fmt.Errorf("备份当前程序失败: %w", err)
		}
		binMovedToPrev = true
	}
	if err := os.Rename(staged, bin); err != nil {
		_ = shared.MoveToTrash(staged)
		if binMovedToPrev {
			_ = os.Rename(prev, bin)
		}
		if savedPrevMoved {
			_ = os.Rename(savedPrev, prev)
		}
		return fmt.Errorf("替换程序失败: %w", err)
	}

	rollbackAll := func() {
		if err := shared.MoveToTrash(bin); err != nil && shared.FileExists(bin) {
			if rErr := os.Rename(bin, fmt.Sprintf("%s.%d.%d.failed", bin, os.Getpid(), time.Now().UnixNano())); rErr != nil {
				fmt.Fprintf(os.Stderr, "[updater] warning: failed to move aside failed binary %s: %v\n", bin, rErr)
			}
		}
		if hadOldBin {
			if binMovedToPrev && shared.FileExists(prev) {
				if err := os.Rename(prev, bin); err != nil {
					fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore binary from %s: %v\n", prev, err)
				}
			}
			if savedPrevMoved && shared.FileExists(savedPrev) {
				if err := os.Rename(savedPrev, prev); err != nil {
					fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore prior backup %s: %v\n", prev, err)
				}
			}
		}
		for _, snap := range metaSnaps {
			if err := snap.restore(); err != nil {
				fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore %s: %v\n", snap.path, err)
			}
		}
		if err := stateSnap.restore(); err != nil {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore state.json: %v\n", err)
		}
		if err := sidecarSnap.restore(); err != nil {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore sidecar.json: %v\n", err)
		}
		if err := mcpSnap.restore(); err != nil {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to restore mcp_config.json: %v\n", err)
		}
	}

	const refRelPrefix = "skills/" + installer.PluginName + "/references/"
	keptRefs := map[string]bool{}
	for _, rel := range metaKeys {
		dst := filepath.Join(u.cfg.PluginDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
			rollbackAll()
			return fmt.Errorf("创建插件元数据目录 %s 失败: %w", rel, err)
		}
		if err := installer.WriteFileAtomic(dst, metaFiles[rel], 0o644); err != nil {
			rollbackAll()
			return fmt.Errorf("写入插件元数据 %s 失败: %w", rel, err)
		}
		if strings.HasPrefix(rel, refRelPrefix) {
			keptRefs[strings.TrimPrefix(rel, refRelPrefix)] = true
		}
	}
	if err := pruneStaleSkillRefs(u.cfg.PluginDir, keptRefs); err != nil {
		rollbackAll()
		return fmt.Errorf("清理过期参考文档失败: %w", err)
	}

	if err := u.recordStateVersion(newVersion, u.currentVersion()); err != nil {
		rollbackAll()
		return fmt.Errorf("写入版本状态失败: %w", err)
	}

	u.setProgress("restarting", 92, "正在重启服务…")
	if _, err := installer.WriteSidecar(u.cfg.PluginDir, bin, u.cfg.RootDir); err != nil {
		rollbackAll()
		return fmt.Errorf("更新 sidecar 配置失败: %w", err)
	}
	if _, err := installer.WriteMCPConfig(u.cfg.PluginDir, bin, u.cfg.RootDir); err != nil {
		rollbackAll()
		return fmt.Errorf("更新 MCP 配置失败: %w", err)
	}

	if savedPrevMoved {
		if err := shared.MoveToTrash(savedPrev); err != nil && shared.FileExists(savedPrev) {
			fmt.Fprintf(os.Stderr, "[updater] warning: failed to clean prior backup %s: %v\n", savedPrev, err)
		}
	}
	installer.CleanupPluginBin(filepath.Dir(bin))
	return nil
}

func pruneStaleSkillRefs(pluginDir string, kept map[string]bool) error {
	refsDir := filepath.Join(pluginDir, "skills", installer.PluginName, "references")
	entries, err := os.ReadDir(refsDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") || kept[e.Name()] {
			continue
		}
		if err := shared.MoveToTrash(filepath.Join(refsDir, e.Name())); err != nil {
			return err
		}
	}
	return nil
}

func resolveZipMetaDest(entryName string, isDir bool) (dest string, preferred bool, ok bool) {
	if isDir {
		return "", false, false
	}
	switch entryName {
	case "agytheme/plugin.json":
		return "plugin.json", true, true
	case "agytheme/README.md":
		return "README.md", true, true
	case "agytheme/assets/logo.svg":
		return "assets/logo.svg", true, true
	case "agytheme/skills/agytheme/SKILL.md":
		return "skills/agytheme/SKILL.md", true, true
	case "agytheme/SKILL.md":
		return "skills/agytheme/SKILL.md", false, true
	}
	for _, spec := range []struct {
		prefix    string
		preferred bool
	}{
		{prefix: "agytheme/skills/agytheme/references/", preferred: true},
		{prefix: "agytheme/references/", preferred: false},
	} {
		if strings.HasPrefix(entryName, spec.prefix) && strings.HasSuffix(entryName, ".md") {
			base := strings.TrimPrefix(entryName, spec.prefix)
			if base != "" && !strings.ContainsAny(base, `/\`) && !strings.Contains(base, "..") && filepath.Base(base) == base {
				return "skills/agytheme/references/" + base, spec.preferred, true
			}
		}
	}
	return "", false, false
}

func (u *Updater) recordStateVersion(newVer, prevVer string) error {
	statePath := filepath.Join(u.cfg.RootDir, "state.json")
	var st persistedState
	shared.ReadJSONFile(statePath, &st)
	if prevVer != "" && prevVer != newVer {
		st.PrevVersion = prevVer
	}
	st.Version = newVer
	st.RolledBackFrom = ""
	if err := os.MkdirAll(filepath.Dir(statePath), 0o755); err != nil {
		return err
	}
	return installer.WriteFileAtomic(statePath, shared.MarshalPretty(st, "  "), 0o644)
}

func readBinaryVersion(bin string) string {
	res := shared.RunCmd(3*time.Second, bin, "version")
	if res.Status != 0 {
		return ""
	}
	v := normalizeVer(strings.TrimSpace(res.Stdout))
	if semverRe.MatchString(v) {
		return v
	}
	return ""
}

// SwapStateVersions swaps version and prevVersion in <rootDir>/state.json and records rolledBackFrom.
// If prevVersion was absent in state.json and restoredBin is provided, it falls back to `<restoredBin> version`.
func SwapStateVersions(rootDir, fallbackCurrent string, restoredBin ...string) (string, string) {
	statePath := filepath.Join(rootDir, "state.json")
	var st persistedState
	shared.ReadJSONFile(statePath, &st)
	cur := normalizeVer(st.Version)
	if cur == "" {
		cur = normalizeVer(fallbackCurrent)
	}
	prev := normalizeVer(st.PrevVersion)
	if prev == "" && len(restoredBin) > 0 && restoredBin[0] != "" {
		prev = readBinaryVersion(restoredBin[0])
	}
	st.Version = prev
	st.PrevVersion = cur
	if cur != "" {
		st.RolledBackFrom = cur
	}
	if err := os.MkdirAll(filepath.Dir(statePath), 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "[updater] warning: failed to create state dir for %s: %v\n", statePath, err)
	} else if err := installer.WriteFileAtomic(statePath, shared.MarshalPretty(st, "  "), 0o644); err != nil {
		fmt.Fprintf(os.Stderr, "[updater] warning: failed to persist state %s after rollback: %v\n", statePath, err)
	}
	return prev, cur
}

func (u *Updater) swapStateVersions(restoredBin string) (string, string) {
	return SwapStateVersions(u.cfg.RootDir, u.currentVersion(), restoredBin)
}

func (u *Updater) downloadFile(ctx context.Context, rawURL, dst string, limit int64, onProgress func(done, total int64)) error {
	if err := u.validateURL(rawURL); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "AgyTheme/"+u.currentVersion())
	resp, err := u.client().Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength > limit {
		return errors.New("安装包体积超出限制")
	}
	f, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer f.Close()

	buf := make([]byte, 32*1024)
	var written int64
	lr := io.LimitReader(resp.Body, limit+1)
	for {
		n, rerr := lr.Read(buf)
		if n > 0 {
			written += int64(n)
			if written > limit {
				return errors.New("安装包体积超出限制")
			}
			if _, werr := f.Write(buf[:n]); werr != nil {
				return werr
			}
			if onProgress != nil {
				onProgress(written, resp.ContentLength)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return rerr
		}
	}
	return f.Close()
}

func (u *Updater) downloadBytes(ctx context.Context, rawURL string, limit int64) ([]byte, error) {
	if err := u.validateURL(rawURL); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "AgyTheme/"+u.currentVersion())
	resp, err := u.client().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("响应内容过大")
	}
	return data, nil
}

func readZipEntry(f *zip.File, limit int64) ([]byte, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("文件体积超出限制")
	}
	return data, nil
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func pickReleaseAssets(assets []ghAsset, version, goos string) (name, url, sumsURL string) {
	wantPlatform := fmt.Sprintf("AgyTheme-%s-%s-universal.zip", version, goos)
	wantAll := fmt.Sprintf("AgyTheme-%s-all-platforms.zip", version)
	var fallbackName, fallbackURL string
	for _, a := range assets {
		switch a.Name {
		case wantPlatform:
			name, url = a.Name, a.BrowserDownloadURL
		case wantAll:
			fallbackName, fallbackURL = a.Name, a.BrowserDownloadURL
		case "SHA256SUMS":
			sumsURL = a.BrowserDownloadURL
		}
	}
	if name == "" {
		name, url = fallbackName, fallbackURL
	}
	return name, url, sumsURL
}

func ParseSHA256Sums(content, filename string) (string, bool) {
	for _, line := range strings.Split(content, "\n") {
		fields := strings.Fields(strings.TrimSpace(line))
		if len(fields) < 2 {
			continue
		}
		hash := fields[0]
		target := strings.TrimPrefix(fields[len(fields)-1], "*")
		if len(hash) == 64 && target == filename {
			return hash, true
		}
	}
	return "", false
}

func summarizeReleaseBody(body string) string {
	var parts []string
	for _, raw := range strings.Split(body, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "```") || strings.HasPrefix(line, "|") {
			continue
		}
		line = strings.TrimLeft(line, "-*• ")
		line = strings.ReplaceAll(line, "`", "")
		line = strings.ReplaceAll(line, "**", "")
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		parts = append(parts, line)
		if len(parts) >= 2 {
			break
		}
	}
	joined := strings.Join(parts, " · ")
	runes := []rune(joined)
	if len(runes) > 64 {
		return string(runes[:63]) + "…"
	}
	return joined
}

func normalizeVer(v string) string {
	return shared.NormalizeVersion(v)
}

func CompareVersion(a, b string) int {
	return shared.CompareVersion(a, b)
}

func isStrictSemVer(ver string) bool {
	return ver != "" && semverRe.MatchString(ver) && shared.IsValidSemVer(ver)
}

func isSemVerPrerelease(ver string) bool {
	return strings.Contains(ver, "-")
}

func isLegacyAutoDumpBody(body string) bool {
	trimmed := strings.TrimSpace(body)
	if trimmed == "" {
		return true
	}
	return strings.Contains(trimmed, "**Full Changelog**:") || strings.Contains(trimmed, "## What's Changed")
}

func resolveReleaseBody(remoteBody, embeddedBody string) string {
	remote := strings.TrimSpace(remoteBody)
	embedded := strings.TrimSpace(embeddedBody)
	if embedded != "" && isLegacyAutoDumpBody(remote) {
		return embedded
	}
	if remote != "" {
		return remote
	}
	return embedded
}

func parseChangelogDate(afterBracket string) string {
	s := strings.TrimSpace(afterBracket)
	s = strings.TrimLeft(s, "-–— \t")
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "(") && strings.HasSuffix(s, ")") {
		s = strings.TrimSpace(s[1 : len(s)-1])
	}
	return s
}

// ParseChangelog parses a Keep-a-Changelog Markdown document into ReleaseEntry items
// sorted in descending SemVer order, ignoring non-SemVer headings such as [Unreleased].
func ParseChangelog(markdown []byte, currentVer string) []ReleaseEntry {
	cur := normalizeVer(currentVer)
	if !isStrictSemVer(cur) {
		cur = ""
	}
	text := strings.ReplaceAll(string(markdown), "\r\n", "\n")
	lines := strings.Split(text, "\n")

	out := make([]ReleaseEntry, 0)
	seen := make(map[string]bool)
	var current *ReleaseEntry
	var buf []string

	flush := func() {
		if current == nil {
			buf = buf[:0]
			return
		}
		current.Body = strings.TrimSpace(strings.Join(buf, "\n"))
		if !seen[current.Version] {
			seen[current.Version] = true
			out = append(out, *current)
		}
		current = nil
		buf = buf[:0]
	}

	for _, line := range lines {
		if strings.HasPrefix(line, "## [") {
			flush()
			rest := line[len("## ["):]
			closeIdx := strings.IndexByte(rest, ']')
			if closeIdx < 0 {
				continue
			}
			ver := normalizeVer(rest[:closeIdx])
			if !isStrictSemVer(ver) {
				continue
			}
			pre := isSemVerPrerelease(ver)
			current = &ReleaseEntry{
				Version:     ver,
				Tag:         "v" + ver,
				PublishedAt: parseChangelogDate(rest[closeIdx+1:]),
				Prerelease:  pre,
				IsCurrent:   cur != "" && ver == cur,
				IsNewer:     cur != "" && !pre && shared.CompareVersion(ver, cur) > 0,
			}
			continue
		}
		if current != nil {
			buf = append(buf, line)
		}
	}
	flush()

	sort.SliceStable(out, func(i, j int) bool {
		return shared.CompareVersion(out[i].Version, out[j].Version) > 0
	})
	return out
}

func lookupEmbeddedRelease(markdown []byte, targetVer string) (body, publishedAt string) {
	norm := normalizeVer(targetVer)
	if !isStrictSemVer(norm) {
		return "", ""
	}
	for _, entry := range ParseChangelog(markdown, "") {
		if entry.Version == norm {
			return entry.Body, entry.PublishedAt
		}
	}
	return "", ""
}

func (u *Updater) sanitizeReleaseURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if err := u.validateURL(trimmed); err != nil {
		return ""
	}
	return trimmed
}

type diskReleasesCache struct {
	SchemaVersion int         `json:"schemaVersion"`
	CachedAt      int64       `json:"cachedAt"`
	ETag          string      `json:"etag,omitempty"`
	Releases      []ghRelease `json:"releases"`
}

func (u *Updater) releasesCachePath() string {
	if strings.TrimSpace(u.cfg.RootDir) == "" {
		return ""
	}
	return filepath.Join(u.cfg.RootDir, "cache", "releases.json")
}

func isReleasesCacheFresh(cachedAt, now int64) bool {
	if cachedAt <= 0 || now < cachedAt {
		return false
	}
	return time.Duration(now-cachedAt)*time.Second < releasesCacheTTL
}

func (u *Updater) filterRemoteReleases(raw []ghRelease) []ghRelease {
	out := make([]ghRelease, 0, len(raw))
	seen := make(map[string]bool, len(raw))
	for _, rel := range raw {
		if rel.Draft {
			continue
		}
		ver := normalizeVer(rel.TagName)
		if !isStrictSemVer(ver) || seen[ver] {
			continue
		}
		seen[ver] = true
		rel.TagName = "v" + ver
		rel.HTMLURL = u.sanitizeReleaseURL(rel.HTMLURL)
		rel.PublishedAt = strings.TrimSpace(rel.PublishedAt)
		rel.Prerelease = rel.Prerelease || isSemVerPrerelease(ver)
		out = append(out, rel)
	}
	return out
}

func (u *Updater) loadReleasesCache() *diskReleasesCache {
	p := u.releasesCachePath()
	if p == "" {
		return nil
	}
	var dc diskReleasesCache
	if !shared.ReadJSONFile(p, &dc) || dc.SchemaVersion != 1 || dc.CachedAt <= 0 {
		return nil
	}
	dc.Releases = u.filterRemoteReleases(dc.Releases)
	return &dc
}

func (u *Updater) saveReleasesCache(dc diskReleasesCache) {
	p := u.releasesCachePath()
	if p == "" {
		return
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return
	}
	dc.SchemaVersion = 1
	raw, err := json.MarshalIndent(dc, "", "  ")
	if err != nil {
		return
	}
	_ = installer.WriteFileAtomic(p, append(raw, '\n'), 0o600)
}

func (u *Updater) mergeReleases(cur string, embedded []ReleaseEntry, remote []ghRelease) ([]ReleaseEntry, string, bool, *ghRelease) {
	validCur := normalizeVer(cur)
	if !isStrictSemVer(validCur) {
		validCur = ""
	}
	byVer := make(map[string]ReleaseEntry, len(embedded)+len(remote))
	for _, emb := range embedded {
		byVer[emb.Version] = emb
	}

	var latestStableRemote *ghRelease
	var latestStableVer string
	for i := range remote {
		rel := remote[i]
		if rel.Draft {
			continue
		}
		ver := normalizeVer(rel.TagName)
		if !isStrictSemVer(ver) {
			continue
		}
		pre := rel.Prerelease || isSemVerPrerelease(ver)
		emb, hasEmb := byVer[ver]
		pubAt := strings.TrimSpace(rel.PublishedAt)
		if pubAt == "" && hasEmb {
			pubAt = emb.PublishedAt
		}
		relURL := u.sanitizeReleaseURL(rel.HTMLURL)
		if relURL == "" && hasEmb {
			relURL = emb.ReleaseURL
		}
		var embBody string
		if hasEmb {
			embBody = emb.Body
		}
		byVer[ver] = ReleaseEntry{
			Version:     ver,
			Tag:         "v" + ver,
			PublishedAt: pubAt,
			Body:        resolveReleaseBody(rel.Body, embBody),
			ReleaseURL:  relURL,
			Prerelease:  pre,
		}
		if !pre && (latestStableRemote == nil || shared.CompareVersion(ver, latestStableVer) > 0) {
			cp := rel
			latestStableRemote = &cp
			latestStableVer = ver
		}
	}

	merged := make([]ReleaseEntry, 0, len(byVer))
	for _, entry := range byVer {
		entry.IsCurrent = validCur != "" && entry.Version == validCur
		entry.IsNewer = validCur != "" && !entry.Prerelease && shared.CompareVersion(entry.Version, validCur) > 0
		merged = append(merged, entry)
	}
	sort.SliceStable(merged, func(i, j int) bool {
		return shared.CompareVersion(merged[i].Version, merged[j].Version) > 0
	})

	var latestVer string
	for _, entry := range merged {
		if !entry.Prerelease {
			latestVer = entry.Version
			break
		}
	}
	updateAvail := latestVer != "" && validCur != "" && shared.CompareVersion(latestVer, validCur) > 0
	return merged, latestVer, updateAvail, latestStableRemote
}

func (u *Updater) syncStatusFromReleases(checkedAt int64, merged []ReleaseEntry, latestStableRemote *ghRelease, isFreshRemote bool) {
	if latestStableRemote == nil {
		return
	}
	remoteVer := normalizeVer(latestStableRemote.TagName)
	if !isStrictSemVer(remoteVer) {
		return
	}

	var matched ReleaseEntry
	found := false
	for _, entry := range merged {
		if entry.Version == remoteVer {
			matched = entry
			found = true
			break
		}
	}
	body := matched.Body
	pubAt := matched.PublishedAt
	relURL := matched.ReleaseURL
	if !found {
		embBody, embPub := lookupEmbeddedRelease(agytheme.EmbeddedChangelog, remoteVer)
		body = resolveReleaseBody(latestStableRemote.Body, embBody)
		pubAt = strings.TrimSpace(latestStableRemote.PublishedAt)
		if pubAt == "" {
			pubAt = embPub
		}
		relURL = u.sanitizeReleaseURL(latestStableRemote.HTMLURL)
	}

	assetName, assetURL, sumsURL := pickReleaseAssets(latestStableRemote.Assets, remoteVer, u.cfg.GOOS)

	u.mu.Lock()
	defer u.mu.Unlock()
	if !isFreshRemote && u.status.CheckedAt > checkedAt {
		return
	}
	cur := normalizeVer(u.cfg.CurrentVersion)
	avail := cur != "" && shared.CompareVersion(remoteVer, cur) > 0
	chkStatus := "up_to_date"
	if avail {
		chkStatus = "update_available"
	}
	if assetURL == "" && u.last != nil && u.last.LatestVersion == remoteVer {
		assetName = u.last.AssetName
		assetURL = u.last.AssetURL
		sumsURL = u.last.SumsURL
	}
	chk := CheckResult{
		CurrentVersion:  cur,
		LatestVersion:   remoteVer,
		UpdateAvailable: avail,
		Status:          chkStatus,
		ReleaseNote:     summarizeReleaseBody(body),
		ReleaseBody:     body,
		PublishedAt:     pubAt,
		ReleaseURL:      relURL,
		AssetName:       assetName,
		AssetURL:        assetURL,
		SumsURL:         sumsURL,
		CheckedAt:       checkedAt,
	}
	u.last = &chk
	if !u.applying {
		if u.status.Phase != "done" || avail {
			u.status.Phase = "idle"
			u.status.Percent = 0
			u.status.Message = ""
		}
		u.status.Error = ""
		u.status.CurrentVersion = cur
		u.status.LatestVersion = chk.LatestVersion
		u.status.UpdateAvailable = chk.UpdateAvailable
		u.status.CheckStatus = chk.Status
		u.status.ReleaseNote = chk.ReleaseNote
		u.status.ReleaseBody = chk.ReleaseBody
		u.status.PublishedAt = chk.PublishedAt
		u.status.ReleaseURL = chk.ReleaseURL
		u.status.CheckedAt = chk.CheckedAt
	}
}

// ListReleases fetches GitHub Releases (with 10-minute local disk cache and ETag revalidation),
// filters out drafts and non-SemVer tags (such as themes-catalog), merges them with the embedded
// bilingual CHANGELOG.md baseline, and falls back gracefully when offline.
func (u *Updater) ListReleases(ctx context.Context, force bool) ReleasesResult {
	u.releasesMu.Lock()
	defer u.releasesMu.Unlock()

	cur := u.currentVersion()
	now := time.Now().Unix()
	embedded := ParseChangelog(agytheme.EmbeddedChangelog, cur)
	cache := u.loadReleasesCache()

	if !force && cache != nil && isReleasesCacheFresh(cache.CachedAt, now) {
		merged, latestVer, updateAvail, latestStable := u.mergeReleases(cur, embedded, cache.Releases)
		u.syncStatusFromReleases(cache.CachedAt, merged, latestStable, false)
		return ReleasesResult{
			CurrentVersion:  cur,
			LatestVersion:   latestVer,
			UpdateAvailable: updateAvail,
			Releases:        merged,
			CachedAt:        cache.CachedAt,
		}
	}

	fallback := func(errMsg string) ReleasesResult {
		var cachedRemote []ghRelease
		var cachedAt int64
		if cache != nil {
			cachedRemote = cache.Releases
			cachedAt = cache.CachedAt
		}
		merged, latestVer, updateAvail, _ := u.mergeReleases(cur, embedded, cachedRemote)
		return ReleasesResult{
			CurrentVersion:  cur,
			LatestVersion:   latestVer,
			UpdateAvailable: updateAvail,
			Releases:        merged,
			Stale:           true,
			CachedAt:        cachedAt,
			Error:           errMsg,
		}
	}

	endpoint := strings.TrimRight(u.cfg.APIBaseURL, "/") + "/releases?per_page=30"
	if err := u.validateURL(endpoint); err != nil {
		return fallback(err.Error())
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return fallback(err.Error())
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "AgyTheme/"+cur)
	if cache != nil && cache.ETag != "" {
		req.Header.Set("If-None-Match", cache.ETag)
	}

	resp, err := u.client().Do(req)
	if err != nil {
		return fallback("网络请求失败")
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified && cache != nil {
		if etag := strings.TrimSpace(resp.Header.Get("ETag")); etag != "" {
			cache.ETag = etag
		}
		cache.CachedAt = now
		u.saveReleasesCache(*cache)
		merged, latestVer, updateAvail, latestStable := u.mergeReleases(cur, embedded, cache.Releases)
		u.syncStatusFromReleases(now, merged, latestStable, true)
		return ReleasesResult{
			CurrentVersion:  cur,
			LatestVersion:   latestVer,
			UpdateAvailable: updateAvail,
			Releases:        merged,
			CachedAt:        now,
		}
	}
	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
		return fallback("请求受限，请稍后重试")
	}
	if resp.StatusCode != http.StatusOK {
		return fallback(fmt.Sprintf("获取更新日志失败 (HTTP %d)", resp.StatusCode))
	}

	rawBody, err := io.ReadAll(io.LimitReader(resp.Body, maxReleasesBytes+1))
	if err != nil {
		return fallback("读取更新日志失败")
	}
	if len(rawBody) > maxReleasesBytes {
		return fallback("更新日志响应超出体积上限")
	}

	var rawReleases []ghRelease
	if err := json.Unmarshal(rawBody, &rawReleases); err != nil {
		return fallback("解析更新日志失败")
	}

	filtered := u.filterRemoteReleases(rawReleases)
	u.saveReleasesCache(diskReleasesCache{
		SchemaVersion: 1,
		CachedAt:      now,
		ETag:          strings.TrimSpace(resp.Header.Get("ETag")),
		Releases:      filtered,
	})
	merged, latestVer, updateAvail, latestStable := u.mergeReleases(cur, embedded, filtered)
	u.syncStatusFromReleases(now, merged, latestStable, true)
	return ReleasesResult{
		CurrentVersion:  cur,
		LatestVersion:   latestVer,
		UpdateAvailable: updateAvail,
		Releases:        merged,
		CachedAt:        now,
	}
}
