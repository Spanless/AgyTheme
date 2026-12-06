package cdp

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/shared"
)

const (
	ColdStartMaxWindowSec  = 30.0
	PostUpdateMaxWindowSec = 45.0
	ActiveWalWindow        = 15 * time.Second
	ActiveWalMinBytes      = 4096
	RelaunchMinGapMs       = 15_000.0
	RelaunchWindowMs       = 120_000.0
	MaxRelaunchesPerWindow = 2
	GracefulExitTimeout    = 8 * time.Second
	GracefulPollInterval   = 100 * time.Millisecond
	PostExitSettleDelay    = 250 * time.Millisecond
	defaultProbeCooldown   = 10 * time.Second
	relaunchGuardFileName  = "agytheme-relaunch-guard.json"
)

type HostProc struct {
	Pid            int
	Channel        string
	AppPath        string
	ElapsedSec     float64
	Cmd            string
	HasCdpFlag     bool
	HasUpdatedFlag bool
}

type RelaunchGuard struct {
	LastRelaunchAtMs   float64   `json:"lastRelaunchAtMs"`
	LastChannel        string    `json:"lastChannel,omitempty"`
	LastOldPid         int       `json:"lastOldPid,omitempty"`
	Reason             string    `json:"reason,omitempty"`
	HandledPids        []int     `json:"handledPids,omitempty"`
	RecentRelaunchesMs []float64 `json:"recentRelaunchesMs,omitempty"`
}

type RelaunchDecision struct {
	Action string
	Reason string
}

var (
	psLineRe      = regexp.MustCompile(`^(\d+)\s+(\S+)\s+(.+)$`)
	darwinAppRe   = regexp.MustCompile(`^(/.*?/Antigravity(?:\s-\sInsiders)?\.app)/Contents/MacOS/(Antigravity(?:\s-\sInsiders)?)(?:\s|$)`)
	nonHostCmdRe  = regexp.MustCompile(`(?i)(?:Helper(?:\s|\.|/)|--type=|language_server|agytheme|crashpad)`)
	cdpFlagRe     = regexp.MustCompile(`--remote-debugging-port(?:=|\s|$)`)
	updatedFlagRe = regexp.MustCompile(`--updated(?:\s|$)`)
)

func DefaultRelaunchGuardFile() string {
	return filepath.Join(shared.RuntimeDir(), relaunchGuardFileName)
}

func ParseDarwinEtimeSeconds(raw string) float64 {
	s := strings.TrimSpace(raw)
	if s == "" {
		return math.NaN()
	}
	days := 0
	if idx := strings.IndexByte(s, '-'); idx != -1 {
		d, err := strconv.Atoi(s[:idx])
		if err != nil || d < 0 {
			return math.NaN()
		}
		days = d
		s = s[idx+1:]
	}
	parts := strings.Split(s, ":")
	if len(parts) != 2 && len(parts) != 3 {
		return math.NaN()
	}
	nums := make([]int, len(parts))
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return math.NaN()
		}
		nums[i] = n
	}
	if len(nums) == 2 {
		return float64(days*86400 + nums[0]*60 + nums[1])
	}
	return float64(days*86400 + nums[0]*3600 + nums[1]*60 + nums[2])
}

func ParseDarwinHostProcs(stdout string, allowStable, allowInsiders bool) []HostProc {
	var found []HostProc
	for _, line := range strings.Split(stdout, "\n") {
		m := psLineRe.FindStringSubmatch(strings.TrimSpace(line))
		if m == nil {
			continue
		}
		pid, err := strconv.Atoi(m[1])
		if err != nil || pid <= 0 {
			continue
		}
		cmd := m[3]
		if nonHostCmdRe.MatchString(cmd) {
			continue
		}
		am := darwinAppRe.FindStringSubmatch(cmd)
		if am == nil {
			continue
		}
		ch := "stable"
		if strings.Contains(strings.ToLower(am[2]), "insiders") {
			ch = "insiders"
		}
		if (ch == "stable" && !allowStable) || (ch == "insiders" && !allowInsiders) {
			continue
		}
		found = append(found, HostProc{
			Pid:            pid,
			Channel:        ch,
			AppPath:        am[1],
			ElapsedSec:     ParseDarwinEtimeSeconds(m[2]),
			Cmd:            cmd,
			HasCdpFlag:     cdpFlagRe.MatchString(cmd),
			HasUpdatedFlag: updatedFlagRe.MatchString(cmd),
		})
	}
	return found
}

func HasActiveConversationWalWrite(conversationsDir string, window time.Duration, now time.Time) bool {
	if conversationsDir == "" {
		return false
	}
	entries, err := os.ReadDir(conversationsDir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".db-wal") {
			continue
		}
		fi, err := e.Info()
		if err == nil && fi.Size() > ActiveWalMinBytes && now.Sub(fi.ModTime()) < window {
			return true
		}
	}
	return false
}

func recentRelaunches(guard RelaunchGuard, nowMs float64) int {
	count := 0
	for _, t := range guard.RecentRelaunchesMs {
		if t > 0 && nowMs-t >= 0 && nowMs-t < RelaunchWindowMs {
			count++
		}
	}
	return count
}

func EvaluateColdStartDecision(proc *HostProc, hasActivePort, hasActiveWal bool, guard RelaunchGuard, nowMs float64, isIgnored bool) RelaunchDecision {
	if proc == nil || proc.HasCdpFlag || isIgnored || hasActivePort {
		return RelaunchDecision{Action: "skip", Reason: "already-ready-or-ignored"}
	}
	maxWindow := ColdStartMaxWindowSec
	if proc.HasUpdatedFlag {
		maxWindow = PostUpdateMaxWindowSec
	}
	if math.IsNaN(proc.ElapsedSec) || math.IsInf(proc.ElapsedSec, 0) || proc.ElapsedSec < 0 || proc.ElapsedSec > maxWindow {
		return RelaunchDecision{Action: "exempt", Reason: "uptime-exceeded"}
	}
	for _, p := range guard.HandledPids {
		if p != 0 && p == proc.Pid {
			return RelaunchDecision{Action: "exempt", Reason: "pid-already-handled"}
		}
	}
	if guard.LastRelaunchAtMs > 0 && nowMs-guard.LastRelaunchAtMs >= 0 && nowMs-guard.LastRelaunchAtMs < RelaunchMinGapMs {
		return RelaunchDecision{Action: "exempt", Reason: "min-gap-cooldown"}
	}
	if recentRelaunches(guard, nowMs) >= MaxRelaunchesPerWindow {
		return RelaunchDecision{Action: "exempt", Reason: "window-cooldown"}
	}
	if hasActiveWal {
		return RelaunchDecision{Action: "exempt", Reason: "active-wal"}
	}
	if proc.HasUpdatedFlag {
		return RelaunchDecision{Action: "relaunch", Reason: "cold-start-post-update"}
	}
	return RelaunchDecision{Action: "relaunch", Reason: "cold-start-unflagged"}
}

func ReadRelaunchGuard(path string) RelaunchGuard {
	var g RelaunchGuard
	if path == "" {
		return g
	}
	_ = shared.ReadJSONFile(path, &g)
	return g
}

func RecordRelaunchGuard(path string, prev RelaunchGuard, proc HostProc, reason string, nowMs float64) error {
	if path == "" {
		return nil
	}
	handled := prev.HandledPids
	if len(handled) > 15 {
		handled = handled[len(handled)-15:]
	}
	next := RelaunchGuard{
		LastRelaunchAtMs: nowMs,
		LastChannel:      proc.Channel,
		LastOldPid:       proc.Pid,
		Reason:           reason,
	}
	seen := map[int]bool{}
	for _, p := range append(append([]int{}, handled...), proc.Pid) {
		if p > 0 && !seen[p] {
			seen[p] = true
			next.HandledPids = append(next.HandledPids, p)
		}
	}
	for _, t := range prev.RecentRelaunchesMs {
		if t > 0 && nowMs-t >= 0 && nowMs-t < RelaunchWindowMs {
			next.RecentRelaunchesMs = append(next.RecentRelaunchesMs, t)
		}
	}
	next.RecentRelaunchesMs = append(next.RecentRelaunchesMs, nowMs)
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp := fmt.Sprintf("%s.tmp.%d", path, os.Getpid())
	if err := os.WriteFile(tmp, append(data, '\n'), 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func defaultConversationsDir(channel string) string {
	home, _ := os.UserHomeDir()
	if home == "" {
		return ""
	}
	sub := "antigravity"
	if channel == "insiders" {
		sub = "antigravity-insiders"
	}
	return filepath.Join(home, ".gemini", sub, "conversations")
}

type RelaunchController struct {
	mu               sync.Mutex
	relaunching      bool
	ignored          map[int]bool
	lastProbeAt      time.Time
	GuardFile        string
	ProbeCooldown    time.Duration
	Supported        func() bool
	Now              func() time.Time
	Probe            func(channelMode string) []HostProc
	HasActivePort    func(ep *bundle.Endpoint) bool
	ConversationsDir func(channel string) string
	Spawn            func(proc HostProc) error
	Logf             func(format string, args ...any)
}

func NewRelaunchController() *RelaunchController {
	return &RelaunchController{
		ignored:          map[int]bool{},
		GuardFile:        DefaultRelaunchGuardFile(),
		ProbeCooldown:    defaultProbeCooldown,
		Supported:        func() bool { return runtime.GOOS == "darwin" },
		Now:              time.Now,
		Probe:            probeDarwinHostProcs,
		HasActivePort:    func(ep *bundle.Endpoint) bool { return ep != nil && shared.ReadPortFromFile(ep.PortFile) > 0 },
		ConversationsDir: defaultConversationsDir,
		Logf:             func(format string, args ...any) { fmt.Printf(format+"\n", args...) },
	}
}

func findEndpointForChannel(eps []bundle.Endpoint, ch string) *bundle.Endpoint {
	for i := range eps {
		if eps[i].Channel == ch {
			return &eps[i]
		}
	}
	if len(eps) > 0 {
		return &eps[0]
	}
	return nil
}

func (r *RelaunchController) MaybeAutoRelaunch(cfg bundle.ActiveConfig, safeMode, runOnce bool) bool {
	if r == nil || safeMode || runOnce || !cfg.Enabled || r.Spawn == nil {
		return false
	}
	if r.Supported != nil && !r.Supported() {
		return false
	}
	if mode, ok := bundle.NormalizeLaunchMode(cfg.LaunchMode); ok && mode != bundle.LaunchModeAutoRelaunch {
		return false
	}
	if v, ok := cfg.Modules["cdpAutoRelaunch"]; ok && !bundle.Truthy(v) {
		return false
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if r.relaunching {
		return false
	}
	now := r.Now()
	if len(r.ignored) > 0 && r.ProbeCooldown > 0 && !r.lastProbeAt.IsZero() && now.Sub(r.lastProbeAt) < r.ProbeCooldown {
		return false
	}
	r.lastProbeAt = now
	procs := r.Probe(cfg.Channel)
	live := make(map[int]bool, len(procs))
	for _, p := range procs {
		live[p.Pid] = true
	}
	for pid := range r.ignored {
		if !live[pid] {
			delete(r.ignored, pid)
		}
	}
	if len(procs) == 0 {
		return false
	}

	nowMs := float64(now.UnixMilli())
	guard := ReadRelaunchGuard(r.GuardFile)
	for i := range procs {
		proc := procs[i]
		if proc.HasCdpFlag || r.ignored[proc.Pid] {
			continue
		}
		ep := findEndpointForChannel(cfg.Endpoints, proc.Channel)
		hasPort := r.HasActivePort != nil && r.HasActivePort(ep)
		convDir := ""
		if r.ConversationsDir != nil {
			convDir = r.ConversationsDir(proc.Channel)
		}
		hasWal := HasActiveConversationWalWrite(convDir, ActiveWalWindow, now)
		d := EvaluateColdStartDecision(&proc, hasPort, hasWal, guard, nowMs, r.ignored[proc.Pid])
		switch d.Action {
		case "skip":
			continue
		case "exempt":
			r.ignored[proc.Pid] = true
			if r.Logf != nil {
				r.Logf("[Daemon] Skipped macOS cold-start auto-relaunch for Antigravity (%s, PID %d, uptime %.0fs): %s",
					proc.Channel, proc.Pid, proc.ElapsedSec, d.Reason)
			}
		case "relaunch":
			r.relaunching = true
			defer func() { r.relaunching = false }()
			r.ignored[proc.Pid] = true
			if err := RecordRelaunchGuard(r.GuardFile, guard, proc, d.Reason, nowMs); err != nil && r.Logf != nil {
				r.Logf("[Daemon] Warning: failed to persist relaunch guard: %v", err)
			}
			if err := r.Spawn(proc); err != nil {
				if r.Logf != nil {
					r.Logf("[Daemon] Failed to spawn macOS cold-start relaunch helper for PID %d (%s): %v", proc.Pid, d.Reason, err)
				}
				return false
			}
			if r.Logf != nil {
				r.Logf("[Daemon] Cold-start auto-relaunching Antigravity (%s, PID %d, uptime %.0fs, %s) with --remote-debugging-port=0",
					proc.Channel, proc.Pid, proc.ElapsedSec, d.Reason)
			}
			return true
		}
	}
	return false
}

type relaunchHostOps struct {
	verifyPid    func(pid int, appPath string) bool
	terminate    func(pid int) error
	isAlive      func(pid int) bool
	openApp      func(appPath string) error
	sleep        func(time.Duration)
	exitTimeout  time.Duration
	pollInterval time.Duration
	settleDelay  time.Duration
}

func executeRelaunchHostWith(pid int, appPath string, ops relaunchHostOps) error {
	appPath = strings.TrimSpace(appPath)
	if pid <= 0 || appPath == "" {
		return errors.New("invalid relaunch target: pid and appPath are required")
	}
	if !ops.verifyPid(pid, appPath) {
		return fmt.Errorf("aborted relaunch: PID %d is no longer an unflagged Antigravity host for %s", pid, appPath)
	}
	if err := ops.terminate(pid); err != nil && ops.isAlive(pid) {
		return fmt.Errorf("failed to signal Antigravity PID %d: %w", pid, err)
	}
	poll := ops.pollInterval
	if poll <= 0 {
		poll = GracefulPollInterval
	}
	maxPolls := int(ops.exitTimeout / poll)
	if maxPolls < 1 {
		maxPolls = 1
	}
	for i := 0; i < maxPolls && ops.isAlive(pid); i++ {
		ops.sleep(poll)
	}
	if ops.isAlive(pid) {
		return fmt.Errorf("aborted relaunch: Antigravity PID %d did not exit cleanly within %s (refusing SIGKILL)", pid, ops.exitTimeout)
	}
	if ops.settleDelay > 0 {
		ops.sleep(ops.settleDelay)
	}
	return ops.openApp(appPath)
}
