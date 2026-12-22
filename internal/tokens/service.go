package tokens

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var (
	ErrRootDirUnset  = errors.New("插件数据目录未配置")
	ErrServiceClosed = errors.New("令牌统计服务已关闭")
)

type ModelBucket struct {
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	Usage        Totals  `json:"usage"`
	Calls        uint64  `json:"calls"`
	EstimatedUSD float64 `json:"estimatedUsd"`
	Priced       bool    `json:"priced"`
}

type TrendPoint struct {
	Key          string        `json:"key"`
	Usage        Totals        `json:"usage"`
	Calls        uint64        `json:"calls"`
	Sessions     uint64        `json:"sessions"`
	EstimatedUSD float64       `json:"estimatedUsd"`
	Models       []ModelBucket `json:"models"`
}

type RetainedSummary struct {
	Items          uint64 `json:"items"`
	TotalTokens    uint64 `json:"totalTokens"`
	Calls          uint64 `json:"calls"`
	MissingSinceMs *int64 `json:"missingSinceMs,omitempty"`
}

type DashboardData struct {
	Cursor             string            `json:"cursor,omitempty"`
	Unchanged          bool              `json:"unchanged,omitempty"`
	GeneratedAtMs      int64             `json:"generatedAtMs"`
	TodayISO           string            `json:"todayIso"`
	CurrentHour        int               `json:"currentHour"`
	DailyTrends        []TrendPoint      `json:"dailyTrends"`
	TodayHourlyTrends  []TrendPoint      `json:"todayHourlyTrends"`
	RecentHourlyTrends []TrendPoint      `json:"recentHourlyTrends"`
	WindowSessions     map[string]uint64 `json:"windowSessions"`
	Retained           *RetainedSummary  `json:"retained,omitempty"`
	Catalog            CatalogInfo       `json:"catalog"`
	ScanWarnings       int               `json:"scanWarnings,omitempty"`
	ScannedItems       int               `json:"scannedItems"`
}

type ServiceOptions struct {
	RootDir string
	Roots   []string
	Now     func() time.Time
	Loc     *time.Location
}

type Service struct {
	rootDir        string
	dbPath         string
	userModelsPath string
	customRoots    []string
	nowFn          func() time.Time
	loc            *time.Location

	mu           sync.Mutex
	closed       bool
	store        *store
	hasScanned   bool
	lastScanned  int
	lastWarnings int
}

func NewService(opts ServiceOptions) *Service {
	root := strings.TrimSpace(opts.RootDir)
	var dbPath, userModelsPath string
	if root != "" {
		root = filepath.Clean(root)
		dbPath = filepath.Join(root, "data", "token-usage.db")
		userModelsPath = filepath.Join(root, "user", "models.json")
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	return &Service{
		rootDir:        root,
		dbPath:         dbPath,
		userModelsPath: userModelsPath,
		customRoots:    opts.Roots,
		nowFn:          nowFn,
		loc:            opts.Loc,
	}
}

func (s *Service) UserModelsPath() string { return s.userModelsPath }
func (s *Service) DBPath() string         { return s.dbPath }

func (s *Service) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	if s.store == nil {
		return nil
	}
	err := s.store.Close()
	s.store = nil
	return err
}

func (s *Service) location() *time.Location {
	if s.loc != nil {
		return s.loc
	}
	return time.Local
}

func (s *Service) roots() []string {
	if s.customRoots != nil {
		return s.customRoots
	}
	return defaultAntigravityRoots()
}

func (s *Service) checkOpenLocked() error {
	if s.closed {
		return ErrServiceClosed
	}
	if s.rootDir == "" || s.dbPath == "" || s.userModelsPath == "" {
		return ErrRootDirUnset
	}
	return nil
}

func (s *Service) ensureReadyLocked() (*store, *Registry, error) {
	if err := s.checkOpenLocked(); err != nil {
		return nil, nil, err
	}
	_, _ = EnsureUserModelsFile(s.userModelsPath)
	if s.store == nil {
		st, err := openStore(s.dbPath)
		if err != nil {
			return nil, nil, err
		}
		s.store = st
	}
	reg := LoadRegistry(s.userModelsPath)
	return s.store, reg, nil
}

func (s *Service) dashboardCursorLocked(dataSeq uint64, now time.Time, reg *Registry) string {
	regState := opaqueHash(reg.Fingerprint() + "\x00" + reg.warning + "\x00" + reg.updatedAt + "\x00" + strconv.Itoa(len(reg.overridden)))
	return fmt.Sprintf("v1:%d:%s:%d:%s:%d:%d",
		dataSeq, now.Format("2006-01-02"), now.Hour(), regState, s.lastWarnings, s.lastScanned)
}

func (s *Service) ClearRetained() (*DashboardData, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, reg, err := s.ensureReadyLocked()
	if err != nil {
		return nil, err
	}
	if err := st.clearRetained(); err != nil {
		return nil, err
	}
	return s.queryDashboardLocked(st, reg)
}

func (s *Service) Dashboard(mode string) (*DashboardData, error) {
	return s.DashboardSince(mode, "")
}

func (s *Service) DashboardSince(mode, knownCursor string) (*DashboardData, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	st, reg, err := s.ensureReadyLocked()
	if err != nil {
		return nil, err
	}
	metaMutated, err := st.syncMetadata(reg, s.location())
	if err != nil {
		return nil, err
	}
	norm := strings.ToLower(strings.TrimSpace(mode))
	shouldScan := norm != "cached" || !s.hasScanned
	scanMutated := false
	if shouldScan {
		full := norm == "full"
		scanned, warnings, mutated, scanErr := s.scanLocked(st, reg, full)
		if scanErr != nil {
			return nil, scanErr
		}
		s.hasScanned = true
		s.lastScanned = scanned
		s.lastWarnings = warnings
		scanMutated = mutated
	}
	dataSeq, err := st.getDataSeq()
	if err != nil {
		return nil, err
	}
	now := s.nowFn().In(s.location())
	curCursor := s.dashboardCursorLocked(dataSeq, now, reg)
	if norm != "full" && s.hasScanned && !metaMutated && !scanMutated && knownCursor != "" && knownCursor == curCursor {
		return &DashboardData{
			Cursor:        curCursor,
			Unchanged:     true,
			GeneratedAtMs: now.UnixMilli(),
			TodayISO:      now.Format("2006-01-02"),
			CurrentHour:   now.Hour(),
			ScanWarnings:  s.lastWarnings,
			ScannedItems:  s.lastScanned,
		}, nil
	}
	return s.queryDashboardLocked(st, reg)
}

func (s *Service) scanLocked(st *store, reg *Registry, full bool) (scanned int, warnings int, mutated bool, err error) {
	discovered, err := discoverAntigravityDBs(s.roots())
	if err != nil {
		return 0, 0, false, err
	}
	stored, err := st.listItems()
	if err != nil {
		return 0, 0, false, err
	}

	type readJob struct {
		db         discoveredDB
		checkpoint *string
		wasMissing bool
	}
	seen := make(map[string]bool, len(discovered))
	var write batchWrite
	var pending []readJob

	for _, item := range discovered {
		seen[item.Key] = true
		prev, known := stored[item.Key]
		reusable := known && !full && prev.ScannerVersion == antigravityScannerVersion
		if reusable && prev.Fingerprint != nil && *prev.Fingerprint == item.Fingerprint {
			if prev.Missing {
				write.Present = append(write.Present, item.Key)
			}
			continue
		}
		var cp *string
		if reusable {
			cp = prev.Checkpoint
		}
		pending = append(pending, readJob{db: item, checkpoint: cp, wasMissing: known && prev.Missing})
	}
	for key, prev := range stored {
		if !prev.Missing && !seen[key] {
			write.Missing = append(write.Missing, key)
		}
	}
	sort.Strings(write.Missing)

	type jobOut struct {
		write itemWrite
		ok    bool
		err   error
	}
	results := make([]jobOut, len(pending))
	loc := s.location()
	workers := min(max(runtime.NumCPU(), 1), 4)
	runBoundedPool(len(pending), workers, func(i int) {
		job := pending[i]
		read, rerr := readAntigravityDB(job.db.Path, job.checkpoint)
		if rerr != nil {
			results[i] = jobOut{err: rerr}
			return
		}
		results[i] = jobOut{
			ok: true,
			write: itemWrite{
				Key:         job.db.Key,
				Fingerprint: job.db.Fingerprint,
				Checkpoint:  read.Checkpoint,
				Appended:    read.Appended,
				WasMissing:  job.wasMissing,
				Events:      prepareEventRows(job.db.Key, read.Events, reg, loc),
			},
		}
	})

	for _, r := range results {
		if r.err != nil {
			warnings++
			continue
		}
		if r.ok {
			write.Items = append(write.Items, r.write)
		}
	}

	nowMs := s.nowFn().UnixMilli()
	if !write.empty() {
		if err := st.applyBatch(write, nowMs, timezoneSignature(loc), reg.Fingerprint()); err != nil {
			return 0, warnings, false, err
		}
		mutated = true
	}
	return len(discovered), warnings, mutated, nil
}

func runBoundedPool(n, workers int, fn func(int)) {
	if n <= 0 {
		return
	}
	if workers <= 1 || n == 1 {
		for i := range n {
			fn(i)
		}
		return
	}
	workers = min(n, workers)
	var cursor atomic.Int64
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				i := int(cursor.Add(1) - 1)
				if i >= n {
					return
				}
				fn(i)
			}
		}()
	}
	wg.Wait()
}

func roundUSD(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
		return 0
	}
	return math.Round(v*1_000_000) / 1_000_000
}

func (s *Service) queryDashboardLocked(st *store, reg *Registry) (*DashboardData, error) {
	loc := s.location()
	now := s.nowFn().In(loc)
	todayISO := now.Format("2006-01-02")
	recentMinHour := now.AddDate(0, 0, -2).Format("2006-01-02") + "T00"
	todayPrefix := todayISO + "T"

	var (
		dataSeq        uint64
		dailyRows      []rollupRecord
		hourlyRows     []rollupRecord
		dailySessions  map[string]uint64
		hourlySessions map[string]uint64
		windowSessions map[string]uint64
		retained       *RetainedSummary
		unmapped       []string
	)
	day7 := now.AddDate(0, 0, -6).Format("2006-01-02")
	day30 := now.AddDate(0, 0, -29).Format("2006-01-02")
	if err := st.readSnapshot(func(tx *sql.Tx) error {
		var err error
		if dataSeq, err = queryDataSeqTx(tx); err != nil {
			return err
		}
		if dailyRows, err = queryRollupTable(tx, "token_daily_rollups", "day", ""); err != nil {
			return err
		}
		if hourlyRows, err = queryRollupTable(tx, "token_hourly_rollups", "hour", recentMinHour); err != nil {
			return err
		}
		if dailySessions, err = querySessionCounts(tx, "token_daily_sessions", "day", ""); err != nil {
			return err
		}
		if hourlySessions, err = querySessionCounts(tx, "token_hourly_sessions", "hour", recentMinHour); err != nil {
			return err
		}
		if windowSessions, err = queryDistinctWindowSessions(tx, todayISO, day7, day30); err != nil {
			return err
		}
		if retained, err = queryRetained(tx); err != nil {
			return err
		}
		unmapped, err = queryUnmappedRawModels(tx, reg)
		return err
	}); err != nil {
		return nil, err
	}

	dailyTrends := buildTrendPoints(dailyRows, dailySessions, reg)
	recentHourly := buildTrendPoints(hourlyRows, hourlySessions, reg)
	todayHourly := make([]TrendPoint, 0, 24)
	for _, pt := range recentHourly {
		if strings.HasPrefix(pt.Key, todayPrefix) {
			todayHourly = append(todayHourly, pt)
		}
	}

	return &DashboardData{
		Cursor:             s.dashboardCursorLocked(dataSeq, now, reg),
		GeneratedAtMs:      now.UnixMilli(),
		TodayISO:           todayISO,
		CurrentHour:        now.Hour(),
		DailyTrends:        dailyTrends,
		TodayHourlyTrends:  todayHourly,
		RecentHourlyTrends: recentHourly,
		WindowSessions:     windowSessions,
		Retained:           retained,
		Catalog:            reg.Info(unmapped),
		ScanWarnings:       s.lastWarnings,
		ScannedItems:       s.lastScanned,
	}, nil
}

func buildTrendPoints(rows []rollupRecord, sessions map[string]uint64, reg *Registry) []TrendPoint {
	if len(rows) == 0 {
		return []TrendPoint{}
	}
	type acc struct {
		point TrendPoint
	}
	byBucket := map[string]*acc{}
	order := make([]string, 0, 64)

	for _, r := range rows {
		a := byBucket[r.Bucket]
		if a == nil {
			a = &acc{point: TrendPoint{Key: r.Bucket, Sessions: sessions[r.Bucket]}}
			byBucket[r.Bucket] = a
			order = append(order, r.Bucket)
		}
		cost, priced := reg.Price(r.CanonicalModel, r.Usage)
		a.point.Usage.add(r.Usage)
		a.point.Calls = satAdd(a.point.Calls, r.Calls)
		a.point.EstimatedUSD += cost
		a.point.Models = append(a.point.Models, ModelBucket{
			ID:           r.CanonicalModel,
			Name:         reg.DisplayName(r.CanonicalModel),
			Usage:        r.Usage,
			Calls:        r.Calls,
			EstimatedUSD: roundUSD(cost),
			Priced:       priced,
		})
	}

	sort.Strings(order)
	out := make([]TrendPoint, 0, len(order))
	for _, k := range order {
		pt := byBucket[k].point
		pt.EstimatedUSD = roundUSD(pt.EstimatedUSD)
		sort.Slice(pt.Models, func(i, j int) bool {
			if pt.Models[i].Usage.TotalTokens != pt.Models[j].Usage.TotalTokens {
				return pt.Models[i].Usage.TotalTokens > pt.Models[j].Usage.TotalTokens
			}
			return pt.Models[i].ID < pt.Models[j].ID
		})
		out = append(out, pt)
	}
	return out
}
